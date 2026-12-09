"""Run the predeclared Hyro Instant strategies and matched ablations."""
from argparse import ArgumentParser
from collections import Counter
from dataclasses import replace
import gzip
import json
from pathlib import Path
from statistics import mean, median

from hyro_instant_data import DAY, END, FIRST, ROOT, STEP, epoch, load
from hyro_instant_replay import Account, CAPITAL, Policy
from hyro_instant_signals import build_signals, retest_entries

OUT = ROOT/'docs/research/hyro-instant-v2-20261209'
BASE = '169c6373fa79ad3ab2a30faf0d34be8777fe3175'
RISK = (.005,.0065,.008)
START_2024 = epoch('2024-01-01')
START_2025 = epoch('2025-01-01')
START_2026 = epoch('2026-01-01')
FEES = (169,250,300,350,699)


def variants():
    for lineup in (('I1',),('I2',),('I1','I2')):
        for risk in RISK:
            yield f'{"-".join(lineup)}/{risk:.2%}', Policy(lineup,risk)
    for risk in RISK:
        combined = Policy(('I1','I2'),risk)
        yield f'VWAP/{risk:.2%}',replace(combined,vwap=True)
        yield f'MEAN-FIRST/{risk:.2%}',replace(combined,mean_first=True)
        yield f'STREAK-BREAK/{risk:.2%}',replace(combined,cooldown_days=2)
    combined = Policy(('I1','I2'),.0065)
    yield 'CYCLE-3/0.65%',replace(combined,qualify_each_cycle=True)
    yield 'GREEN-DAYS/0.65%',replace(combined,qualifying_min_net=.0025*CAPITAL)
    yield 'FAVORABLE-FIRST/0.65%',replace(combined,adverse_first=False)
    yield 'FRICTION-STRESS/0.65%',replace(combined,fee=.0009,slip=.001)
    for risk in RISK:
        tier = replace(combined,risk=risk)
        yield f'RETEST-15M/{risk:.2%}',tier
        yield f'COST-GATE/{risk:.2%}',replace(tier,max_cost_r=.18)
    yield 'RETEST-COST/0.65%',replace(combined,max_cost_r=.18)
    yield 'MARGIN-5X/0.65%',replace(combined,leverage=5.)
    yield 'UNCENSORED-ZERO-COST/0.65%',replace(combined,fee=0.,slip=0.,enforce_firm=False)
    for lineup in (('I1',),('I2',),('I1','I2')):
        yield f'UNCENSORED-{"-".join(lineup)}/0.65%',replace(Policy(lineup,.0065),enforce_firm=False)


def purchase_summary(runs):
    cash = [r['cash'] for r in runs]
    return dict(starts=len(runs),survivors=sum(r['failure'] is None for r in runs),
                any_payout=sum(r['payout_count']>0 for r in runs),zero_cash=sum(int(c==0) for c in cash),
                median_survival_days=median(r['survival_days'] for r in runs),
                mean_cash=mean(cash),median_cash=median(cash),
                cash_after_fee={str(fee):dict(mean_net=mean(cash)-fee,median_net=median(cash)-fee,
                                              mean_roi=(mean(cash)-fee)/fee,median_roi=(median(cash)-fee)/fee,
                                              recovered=sum(int(c>=fee) for c in cash)) for fee in FEES})


def run_policy(data,signals,policy):
    periods = {
        '2024': (START_2024,START_2025),
        '2025': (START_2025,START_2026),
        '2026': (START_2026,END),
        'pinned': (START_2025,END),
    }
    results = {name:Account(data,signals,policy).run(start,end) for name,(start,end) in periods.items()}
    if policy.enforce_firm:
        purchases = []
        for month in range(1,13):
            start = epoch(f'2025-{month:02}-01')
            purchases.append(Account(data,signals,policy).run(start,start+365*DAY))
        results['purchases'] = purchases
        results['purchase_summary'] = purchase_summary(purchases)
    return results


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--cache',type=Path,default=ROOT/'.tmp/hyro-instant-v2')
    parser.add_argument('--funding-cache',type=Path,default=ROOT/'.tmp/crypto-prop-2step')
    parser.add_argument('--download',action='store_true')
    parser.add_argument('--output',type=Path,default=OUT/'receipt.json.gz')
    args = parser.parse_args()
    data,inputs = load(args.cache,args.funding_cache,args.download)
    signals = build_signals(data)
    retests = retest_entries(data,signals)
    signal_counts = {name:dict(Counter(s.engine for bar,group in signals.items()
                                       if start<=data_epoch(bar)<end for s in group))
                     for name,(start,end) in {
                         '2024':(START_2024,START_2025),'2025':(START_2025,START_2026),
                         '2026':(START_2026,END),'pinned':(START_2025,END),
                     }.items()}
    results = {}
    for name,policy in variants():
        entries = retests if name.startswith('RETEST-') else signals
        results[name] = run_policy(data,entries,policy)
        result = results[name]['pinned']
        print(name,result['stats']['trades'],result['stats']['win_rate'],result['stats']['profit_factor'],
              result['stats']['max_losing_streak'],result['survival_days'],result['failure'],
              result['payout_count'],round(result['cash'],2),flush=True)
    payload = dict(schema='hyro-instant-purpose-built/v1',base=BASE,inputs=inputs,
                   signal_counts=signal_counts,retest_signals=sum(len(g) for g in retests.values()),results=results)
    args.output.parent.mkdir(exist_ok=True,parents=True)
    args.output.write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))


def data_epoch(bar):
    return FIRST+bar*STEP


if __name__=='__main__':
    main()
