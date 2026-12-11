"""Offline, bounded Phase 2 cohort screen. No account credentials, orders or promotion.
Uses the existing Cell47 native-style research engine, NOT provider qualification.
All starts overlap; use for ranking hypotheses only, not probability guarantees.
"""
import argparse
import json
from collections import Counter
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from statistics import median
import crypto_prop_2step_campaign as campaign
import crypto_prop_2step_data as data_module
from crypto_prop_2step_data import epoch, load_campaign, main as download
from crypto_prop_equity_ramp_replay import SprintOnly
from crypto_prop_profiles import load_profiles
from crypto_prop_ten_coin import SYMBOL_UNIVERSE, ENGINES, raw_lineup, macro_filter, DAY
from phase2_hyro_instant_screen import screen as instant_screen, qualifying_trade

# Exclude the previously disputed November and sealed December windows from this new screen.
START = epoch('2025-01-01')
END = epoch('2026-11-01')
STARTS = tuple(range(START, END-90*DAY+1, 7*DAY))
MONTH_STARTS = tuple(epoch(f'{y}-{m:02d}-01') for y in (2025,2026) for m in range(1,13)
                     if START <= epoch(f'{y}-{m:02d}-01') < END)
FIRMS = ('CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL')
COSTS = {'base':(.0006,.0005),'adverse':(.0006,.001)}
PORTFOLIOS = {
    'cell47':tuple(ENGINES),
    'c1_c2':tuple(ENGINES[:2]),
    'c2_c6':tuple(ENGINES[1:]),
    'c1_c6':(ENGINES[0],ENGINES[2]),
}
def summarize(rows, phases):
    durations=[r['days_to_pass'] for r in rows if r['days_to_pass'] is not None]
    return {'starts':len(rows),'required_phases':phases,'completed':len(durations),
            'by_day':{str(d):sum(x<=d for x in durations) for d in (30,32,60,90)},
            'passing_median_days':median(durations) if durations else None,
            'nonpassing_failures':dict(Counter(r['failure'] for r in rows if r['days_to_pass'] is None and r['failure'])),
            'nonpassing_censored':sum(r['days_to_pass'] is None and not r['failure'] for r in rows)}
def evaluation_row(cls,tape,offers,trail,start,profile):
    r=cls(tape,offers,trail,start,start+90*DAY,'PHASE_1',profile=deepcopy(profile)).run()
    required=len(profile['eval_targets'])
    complete=len(r['phases'])==required
    return {'start':start,'end':start+90*DAY,'days_to_pass':(r['phases'][-1]['passed_at']-start)/DAY if complete else None,
            'phases':r['phases'],'failure':r['failure'],'failure_at':r['failure_at'],'drawdown':r['drawdown'],
            'entries':len(r['entries']),'entries_by_engine':dict(Counter(x['engine'] for x in r['entries'])),
            'counters':r['counters']}
def funded_row(tape,offers,trail,start,end,profile):
    r=SprintOnly(tape,offers,trail,start,end,'FUNDED',profile=deepcopy(profile)).run()
    return {'start':start,'end':end,'balance':r['balance'],'equity':r['equity'],'drawdown':r['drawdown'],
            'failure':r['failure'],'failure_at':r['failure_at'],'entries':len(r['entries']),
            'entries_by_engine':dict(Counter(x['engine'] for x in r['entries'])),
            'model_withdrawals':r['payouts'],'months':r['months'],'counters':r['counters']}
def main():
    p=argparse.ArgumentParser()
    p.add_argument('--download',action='store_true')
    p.add_argument('--out',required=True)
    p.add_argument('--smoke',action='store_true')
    args=p.parse_args()
    # Do not even retrieve the disputed November or sealed December windows.
    data_module.MONTHS=tuple(m for m in data_module.MONTHS if m < '2026-11')
    if args.download:download(SYMBOL_UNIVERSE)
    source,manifest=load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    tape=campaign.Tape(source,SYMBOL_UNIVERSE)
    raw,trail=raw_lineup(tape.trade,START,END)
    all_offers=macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    profiles=load_profiles()
    starts=STARTS[:2] if args.smoke else STARTS
    months=MONTH_STARTS[:2] if args.smoke else MONTH_STARTS
    assert args.smoke or len(starts)>=60
    assert qualifying_trade(1250,12.5) and qualifying_trade(1250,-12.5) and not qualifying_trade(1250,12.49) and not qualifying_trade(1249,100)
    results=[]
    for cost,(fee,slip) in COSTS.items():
        campaign.TAKER,campaign.SLIP=fee,slip
        for firm in FIRMS:
            profile=profiles[firm]
            for book,engines in PORTFOLIOS.items():
                for width in (5,10):
                    universe=set(SYMBOL_UNIVERSE[:width])
                    offers={at:[s for s in rows if s.symbol in universe and s.engine in engines] for at,rows in all_offers.items()}
                    ev=[evaluation_row(SprintOnly,tape,offers,trail,start,profile) for start in starts]
                    funded=deepcopy(profile)
                    funded['payout_harvest']={'mid_month':.05,'month_end_min':.05}
                    fo=[funded_row(tape,offers,trail,start,min(END,MONTH_STARTS[MONTH_STARTS.index(start)+1] if MONTH_STARTS.index(start)+1<len(MONTH_STARTS) else END),funded) for start in months]
                    row={'firm_profile_proxy':firm,'portfolio':book,'engines':engines,'symbols':sorted(universe),'cost':cost,
                         'evaluation':summarize(ev,len(profile['eval_targets'])),'evaluation_cohorts':ev,
                         'funded_monthly':{'starts':len(fo),'with_modeled_withdrawal':sum(bool(x['model_withdrawals']) for x in fo),
                                           'failure_count':sum(bool(x['failure']) for x in fo)},
                         'funded_cohorts':fo,
                         'funded_continuous':funded_row(tape,offers,trail,START,END,funded) if not args.smoke else None}
                    results.append(row)
                    print(firm,book,width,cost,row['evaluation'],row['funded_monthly'],flush=True)
    result={'schema':'phase2-cell47-cohort-screen/v1','scope':'reused market research only','smoke':args.smoke,
            'start':START,'end_exclusive':END,'starts':list(starts),'source_manifest':manifest,'results':results,
            'limitations':['Historical hourly trade and mark archive, no actual provider fills.',
                           'Provider profile proxies, not current contract parity; no authoritative min-day, reset, consistency, exposure or payout eligibility evidence.',
                           'Breakout is one-step, not a new two-step offer. No commercial automation authorization established.',
                           'Modeled withdrawals are not actual payouts. No promotion. Overlapping dates are not independent trials.',
                           'No 15/20/30-asset or provider qualification in this first screen.']}
    output=Path(args.out);output.parent.mkdir(parents=True,exist_ok=True);output.write_text(json.dumps(result,indent=2,allow_nan=False))
    instant=instant_screen(tape,all_offers,trail,months,END,PORTFOLIOS,COSTS)
    output.with_name('hyro-instant-first-cycle.json').write_text(json.dumps(instant,indent=2,allow_nan=False))
if __name__=='__main__':main()
