"""Compare legacy and sampled execution-cost assumptions on frozen offers."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
from statistics import mean

from personal_crypto_intraday_playbook import admit, Setup, stressed_net_rr
from commercial_d import load, month
from commercial_e import load_broader
from personal_crypto_lineup import load_m5, source_offers, WIDTH
from personal_crypto_one_percent import DailyCappedAccount, DAY
from crypto_development import ROOT

OUT = ROOT / 'docs/research/personal-crypto-cost-calibration-20261205'
BTC_ETH = {'BTCUSDT','ETHUSDT'}


class CostAccount(DailyCappedAccount):
    def __init__(self, name, scope, tail, reserves, ids, data, risk):
        super().__init__(name, ids, risk, 10, tail, data['specs'], data['start'], data['end'])
        self.scope, self.reserves = scope, reserves

    def entry_costs(self, signal):
        fee, slip = super().entry_costs(signal)
        if self.scope == 'legacy':
            return fee, slip
        if signal['symbol'] in BTC_ETH:
            slip = self.reserves['tail' if self.stress else 'ordinary']/10000
        return (.00055 if self.scope=='bybit' else fee), slip


def replay(data, offers, reserves, exposure_only=False, lineup_names=None, rank_by_net_reward=False):
    names = lineup_names or (('swings',) if exposure_only else ('swings','shock','turbo'))
    lineups = {k:offers[k] for k in names}
    venues = ('binance-futures','bybit') if exposure_only else ('legacy','binance-futures','bybit')
    risks = (1.5,2) if exposure_only else (1,)
    pads = (True,) if exposure_only else (False,True)
    accounts = {
        (lineup, venue, stress, risk): CostAccount(
            lineup,venue,stress,reserves.get(venue, {}),{s['strategy_id'] for s in signals},data,risk,
        ) for lineup,signals in lineups.items()
        for venue in venues for stress in pads for risk in risks
    }
    due = {name:defaultdict(list) for name in lineups}
    for name, rows in lineups.items():
        for signal in rows:
            due[name][signal['at']].append(Setup(
                signal['at'],signal['symbol'],signal['strategy_id'],signal['side'],signal['reference'],
                signal['stop'],signal['target'],signal['maximum_hold_ms'],
            ))
    openings, closes, funding = defaultdict(dict), defaultdict(dict), defaultdict(lambda:defaultdict(list))
    for symbol, series in data['prices'].items():
        for row in series['rows']:
            openings[row['t']][symbol] = row
            closes[row['t']+WIDTH[series['timeframe']]][symbol] = row
    for symbol, events in data['funding'].items():
        for f in events:
            funding[int(f['fundingTime'])][symbol].append(f)

    start,end = data['start'],data['end']
    current = month(start)
    snapshots = {key:{} for key in accounts}
    marks = {}
    for at in sorted(set(openings)|set(closes)|set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s:b['c'] for s,b in closes[at].items()})
        next_month = month(at)
        for key, account in accounts.items():
            account.step(at,closes[at],{},[],funding[at],marks)
            if next_month != current:
                snapshots[key][current] = account.equity(marks)
        current = next_month
        if at == end:
            break
        marks.update({s:b['o'] for s,b in openings[at].items()})
        for name in names if rank_by_net_reward else ():
            scores = []
            for setup in due[name].get(at,[]):
                opening = openings[at].get(setup.symbol)
                score = stressed_net_rr(setup,opening['o']) if opening else None
                if score is not None and score>0:
                    scores.append((score,setup))
            if at in due[name]:
                due[name][at] = [s for _,s in sorted(scores,key=lambda pair:(-pair[0],pair[1].symbol,pair[1].strategy))]
        for key, account in accounts.items():
            admit(account,at,openings[at],due[key[0]].get(at,[]),marks)

    summary = {}
    for key, account in accounts.items():
        totals = account.finish(marks)
        components = defaultdict(Counter)
        for d in account.decisions:
            components[d['strategy_id']]['closed'] += 1
            components[d['strategy_id']]['net_cash'] += d['net']
        snapshots[key][month(end-1)] = account.balance
        months = {}
        previous = account.initial
        for name, equity in sorted(snapshots[key].items()):
            months[name] = round(100*(equity/previous-1),4)
            previous = equity
        natural = [d for d in account.decisions if d['reason']!='TERMINAL_CLOSE']
        case = ':'.join([key[0],key[1],'tail' if key[2] else 'ordinary'])
        if exposure_only:
            case += f':{key[3]}pct'
        summary[case] = {
            'entries':account.sequence,'calendar_days':(end-start)//DAY,
            'active_days':len([n for n in account.entries_per_day.values() if n>0]),
            'full_tp_exits':account.events['TARGET'],'natural_closed':len(natural),
            'profit_factor':totals['profit_factor'],'net_return_pct':round(totals['return_pct'],4),
            'net_expectancy_r':mean(d['net']/d['risk_money'] for d in natural) if natural else None,
            'sampled_dd_pct':round(totals['close_sampled_drawdown_pct'],4),'months':months,
            'commission_cash':round(totals['commission_money'],2),
            'funding_cash_paid':round(totals['funding_net_paid'],2),
            'peak_lock':totals['total_lock'],
            'components':{s:dict(m)|{'net_cash':round(m['net_cash'],2)} for s,m in components.items()},
        }
    return summary


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('november_native_m5_archives',type=Path)
    args=parser.parse_args()
    quote_raw=(OUT/'quotes.json').read_bytes()
    reserves={venue:row['reserve_bps_per_side'] for venue,row in json.loads(quote_raw)['venue_summary'].items()}
    result, inputs = {}, {}
    for scope in ('HISTORY','NOVEMBER'):
        data, saved, source = (load if scope=='HISTORY' else load_broader)(scope)
        extra = load_m5(args.november_native_m5_archives,data) if scope=='NOVEMBER' else {}
        selected = source_offers(data,saved)['selected']
        inputs[scope] = (data,selected)
        result[scope]={'source_sha256':source,'symbols':sorted(data['prices']),
                       'm5_archives':extra,'cases':replay(data,selected,reserves)}
    for venue in reserves:
        h,n = (result[s]['cases'][f'swings:{venue}:tail'] for s in ('HISTORY','NOVEMBER'))
        if min(h['net_return_pct'],n['net_return_pct'])<=0 or sum(v>0 for v in h['months'].values())<2:
            break
    else:
        for scope, (data,selected) in inputs.items():
            result[scope]['higher_risk'] = replay(data,selected,reserves,exposure_only=True)
    source_paths = [Path(__file__), ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py']
    (OUT/'replay.json').write_text(json.dumps({
        'quote_summary_sha256':hashlib.sha256(quote_raw).hexdigest(),
        'engine_sha256':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in source_paths},
        'scopes':result,
    },indent=2,allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
