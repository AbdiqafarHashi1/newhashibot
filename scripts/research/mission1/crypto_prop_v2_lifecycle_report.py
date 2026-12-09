"""Generate the paired comparison and individual payout ledgers."""
from argparse import ArgumentParser
import csv
import gzip
import json
from pathlib import Path
from statistics import median

from crypto_prop_2step_campaign import DAY, iso

RECEIPTS = ('screen','followup','directional','stress','headroom-stress','confirmation-2023',
            'prior-2024','base-stress','supplemental','2023-final','2024-final','staggered-final')


def read(path):
    with gzip.open(path,'rt') as source:
        return json.load(source)


def money(v):
    return f'{v:,.2f}'


def metrics(arm):
    s=arm['summary']
    o=s['overall']
    completed90=sum(len(c['phases'])==2 and c['phases'][1]['passed_at']-c['start']<=90*DAY for c in arm['evaluation'])
    return dict(starts=o['starts'], p1=o['phase1'], full=o['full'], by30=o['under30'], by90=completed90,
                median_days=o['median_days'], paid=o['paid'], repeat=s['repeat_paid_paths'],
                purchase_to_cash=median(s['first_payout_times_days']) if s['first_payout_times_days'] else None,
                prepass=s['prepass_firm_breaches'], postpass=o['firm_breaches'], guards=o['guard_stops'],
                solo=s['standalone_months_paid'], funded_months=len(arm['funded']),
                continuous=s['continuous_paid_months'], cash=s['continuous_cash80'],
                low=s['continuous_min_equity'], end=s['continuous_equity'],
                cash_plus_equity=s['continuous_cash80_plus_equity'], drawdown=s['continuous_drawdown'],
                termination=s['continuous_failure'], failure_at=iso(arm['continuous']['failure_at']))


def write_rows(path,rows):
    with path.open('w',newline='') as out:
        writer=csv.DictWriter(out,fieldnames=list(rows[0]),lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('folder',type=Path)
    args=parser.parse_args()
    rec={n:read(args.folder/f'{n}.json.gz')['results'] for n in RECEIPTS}
    out={run:{name:metrics(r) for name,r in bundle.items()} for run,bundle in rec.items()}
    write_rows(args.folder/'all-arms.csv',[dict(run=run,variant=name,**m)
                                         for run,rows in out.items() for name,m in rows.items()])
    rows=[]
    for run in ('base-stress','supplemental','2023-final','2024-final','staggered-final'):
        for name,arm in rec[run].items():
            paths=[('continuous',arm['continuous']),*[(iso(c['start'])[:10],c) for c in arm['evaluation']]]
            for start,case in paths:
                for sequence,p in enumerate(case['payouts'],1):
                    rows.append(dict(run=run,variant=name,path=start,sequence=sequence,month=p['month'],
                                     at=iso(p['at']),gross=p['gross'],cash80=p['cash80'],cash90=p['cash90'],
                                     trigger=p['trigger']))
    write_rows(args.folder/'payout-ledger.csv',rows)
    comparisons=[
        ('Matched benchmark and original stress','base-stress'),
        ('Supplemental execution stress','supplemental'),
        ('2023 confirmation quarter','2023-final'),
        ('2024 previously inspected dates','2024-final'),
        ('Staggered starts on the pinned tape','staggered-final'),
    ]
    lines=['# Lifecycle comparison','','Cash at the 80% split. Drawdown and trough follow the replay’s marked-equity convention.',
           'Payout and repeat counts are right-censored. A guard exit means the continuous simulated account stopped.']
    for title,run in comparisons:
        lines+=['',f'## {title}','','| Arm | P1 | Full | Day 30 / 90 | Median days | First / repeat pay | Median days to first cash | Standalone paid | Continuous paid | Cash | Equity plus cash | Trough | Firm pre / post | Post-pass guards | Continuous exit |',
                 '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|']
        for name,r in out[run].items():
            m = money(r['median_days']) if r['median_days'] is not None else '—'
            d = money(r['purchase_to_cash']) if r['purchase_to_cash'] is not None else '—'
            lines.append(f"| {name} | {r['p1']} | {r['full']}/{r['starts']} | {r['by30']} / {r['by90']} | {m} | {r['paid']} / {r['repeat']} | {d} | {r['solo']}/{r['funded_months']} | {r['continuous']} | {money(r['cash'])} | {money(r['cash_plus_equity'])} | {money(r['low'])} | {r['prepass']} / {r['postpass']} | {r['guards']} | {r['termination'] or 'Survived'} |")
    (args.folder/'COMPARISON.md').write_text('\n'.join(lines)+'\n')


if __name__=='__main__':
    main()
