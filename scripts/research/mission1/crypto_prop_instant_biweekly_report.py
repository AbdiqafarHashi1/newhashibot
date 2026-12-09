"""Export comparable account and fee statistics from the frozen replay receipt."""
from argparse import ArgumentParser
import csv
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
from statistics import mean, median

from crypto_prop_2step_data import monthly_end
from crypto_prop_instant_biweekly import DAY, OUT, measure


def account_rows(results):
    for name, runs in results.items():
        for window in ('pinned', '2024', 'full'):
            account = runs[window]
            summary = measure(account)
            calendar_days = (account['end'] - account['start']) / DAY
            paying_windows = {review_bucket(account['start'], payout['at']) for payout in account['payouts']}
            yield dict(variant=name, window=window, calendar_days=calendar_days,
                       paid_14d_buckets=len(paying_windows), cash_per_14d=summary['cash'] * 14 / calendar_days,
                       cash_per_calendar_month=summary['cash'] / {'pinned': 23, '2024': 12, 'full': 35}[window],
                       min_equity=account['min_equity'], **summary)



def review_bucket(start, at):
    return max(0, (at-start-1) // (14*DAY))


def to_date(at):
    return datetime.fromtimestamp(at, timezone.utc).date().isoformat()


def payout_period_rows(results):
    for name, runs in results.items():
        account = runs['pinned']
        start, end = account['start'], account['end']
        payouts = account['payouts']
        months = sorted({to_date(day)[:7] for day in range(start,end,DAY)})
        for month in months:
            paid = [payout for payout in payouts if payout['month'] == month]
            yield dict(variant=name, period='month', start=f'{month}-01', end=to_date(monthly_end(month)),
                       payouts=len(paid), cash80=sum(payout['cash80'] for payout in paid))
        for bucket, epoch in enumerate(range(start,end,14*DAY)):
            paid = [payout for payout in payouts if review_bucket(start,payout['at']) == bucket]
            yield dict(variant=name, period='14d', start=to_date(epoch), end=to_date(min(epoch+14*DAY,end)),
                       payouts=len(paid), cash80=sum(payout['cash80'] for payout in paid))


def fee_rows(results):
    for name, runs in results.items():
        purchases = runs.get('purchases')
        if purchases is None:
            continue
        path_cash = [measure(purchase)['cash'] for purchase in purchases]
        single_cash = measure(runs['pinned'])['cash']
        for fee in (300, 350):
            yield dict(variant=name, fee=fee, observed_starts=len(purchases),
                       survival_365d=sum(not p['terminated'] for p in purchases),
                       zero_cash_starts=sum(cash == 0. for cash in path_cash),
                       recovered_fee_starts=sum(cash >= fee for cash in path_cash),
                       mean_cash=mean(path_cash), median_cash=median(path_cash),
                       mean_net_cash=mean(path_cash) - fee, mean_net_roi=(mean(path_cash) - fee) / fee,
                       median_net_cash=median(path_cash) - fee,
                       pinned_net_cash=single_cash - fee, pinned_net_roi=(single_cash - fee) / fee)


def replacement_rows(results):
    for name, runs in results.items():
        replacement = runs.get('replacement')
        if replacement is None:
            continue
        initial_cash = measure(runs['pinned'])['cash']
        for budget in (1, 2):
            attempts = replacement['attempts'][:budget]
            segments = [segment for segment in replacement['segments']
                        if segment.get('replacement_attempt', 0) <= budget]
            amounts = [payout['cash80'] for segment in segments for payout in segment['payouts']]
            fees = sum(attempt['fee'] for attempt in attempts)
            yield dict(variant=name, replacement_budget=budget, challenges_purchased=len(attempts),
                       returned_to_funded=sum(attempt['funded_at'] is not None for attempt in attempts),
                       funded_accounts_stopped=sum(segment['terminated'] for segment in segments),
                       payout_count=len(amounts), cash=sum(amounts), fees=fees,
                       net_cash=sum(amounts) - fees, no_replacement_cash_credit=initial_cash - 240 * budget)


def export_csv(path, rows):
    values = list(rows)
    with path.open('w', newline='') as out:
        writer = csv.DictWriter(out, fieldnames=list(values[0]), lineterminator='\n')
        writer.writeheader()
        writer.writerows(values)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--receipt', type=Path, default=OUT / 'receipt.json.gz')
    parser.add_argument('--output-dir', type=Path, default=OUT)
    args = parser.parse_args()
    with gzip.open(args.receipt, 'rt') as source:
        results = json.load(source)['results']
    args.output_dir.mkdir(parents=True, exist_ok=True)
    export_csv(args.output_dir / 'account-summary.csv', account_rows(results))
    export_csv(args.output_dir / 'instant-fee-sensitivity.csv', fee_rows(results))
    export_csv(args.output_dir / 'active-replacements.csv', replacement_rows(results))
    export_csv(args.output_dir / 'pinned-payout-periods.csv', payout_period_rows(results))


if __name__ == '__main__':
    main()
