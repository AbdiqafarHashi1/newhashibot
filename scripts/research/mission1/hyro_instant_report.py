"""Export Hyro Instant window, purchase and payout evidence from a frozen receipt."""
from argparse import ArgumentParser
import csv
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path

from hyro_instant_data import FIRST, STEP
from hyro_instant_study import FEES, OUT


def date(t):
    return datetime.fromtimestamp(t,timezone.utc).date().isoformat()


def time(t):
    return datetime.fromtimestamp(t,timezone.utc).isoformat()


def account_row(name, label, account):
    row = dict(variant=name,window=label,start=date(account['start']),end_exclusive=date(account['end']),
               failure=account['failure'],survival_days=account['survival_days'],
               qualifying_utc_days=account['qualifying_utc_days'],warnings=account['warnings'],
               payout_count=account['payout_count'],first_cash_day=account['first_cash_day'],
               cash=account['cash'],cash_per_14d=account['cash_per_14d'],cash_per_month=account['cash_per_month'],
               ending_balance=account['ending_balance'],min_equity=account['min_equity'],
               max_drawdown=account['max_drawdown'],**account['stats'])
    for fee in FEES:
        row[f'net_cash_fee_{fee}'] = account['cash']-fee
        row[f'net_roi_fee_{fee}'] = (account['cash']-fee)/fee
    return row


def export(path, rows):
    rows = list(rows)
    with path.open('w',newline='') as out:
        writer = csv.DictWriter(out,fieldnames=list(rows[0]),lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--receipt',type=Path,default=OUT/'receipt.json.gz')
    parser.add_argument('--output-dir',type=Path,default=OUT)
    args = parser.parse_args()
    with gzip.open(args.receipt,'rt') as source:
        results = json.load(source)['results']
    windows,purchases,payouts,sensitivity = [],[],[],[]
    for name,runs in results.items():
        cases = [(w,runs[w]) for w in ('pinned','2024','2025','2026')]
        buys = [('purchase',buy) for buy in runs.get('purchases',())]
        windows.extend(account_row(name,label,account) for label,account in cases)
        purchases.extend(account_row(name,label,account) for label,account in buys)
        for label,account in cases+buys:
            for payout in account['payouts']:
                payouts.append(dict(variant=name,window=label,activation=date(account['start']),
                                    bar_utc=time(FIRST+payout['bar']*STEP),gross=payout['gross'],
                                    cash80=payout['cash'],excess_on_reset=payout['reset_forfeit'],
                                    qualifying_days=payout['qualifying_days']))
        if buys:
            summary = runs['purchase_summary']
            for fee,stats in summary['cash_after_fee'].items():
                sensitivity.append(dict(variant=name,fee=fee,starts=summary['starts'],
                                        survivors=summary['survivors'],any_payout=summary['any_payout'],
                                        median_survival_days=summary['median_survival_days'],
                                        mean_cash=summary['mean_cash'],median_cash=summary['median_cash'],**stats))
    args.output_dir.mkdir(exist_ok=True,parents=True)
    export(args.output_dir/'window-summary.csv',windows)
    export(args.output_dir/'purchase-ledger.csv',purchases)
    export(args.output_dir/'payout-ledger.csv',payouts)
    export(args.output_dir/'fee-sensitivity.csv',sensitivity)


if __name__=='__main__':
    main()
