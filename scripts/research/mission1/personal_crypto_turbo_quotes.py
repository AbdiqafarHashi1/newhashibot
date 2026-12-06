"""Passive retest quote replay, with trade-through and visible-size gates."""
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
import argparse
import hashlib
import json
from pathlib import Path
from statistics import mean

from personal_crypto_quote_costs import VENUES, SYMBOLS, DATES, SECOND, midpoint
from cross_venue_quotes import quote_grid
from crypto_development import ROOT

OUT = ROOT/'docs/research/personal-crypto-aggressive-turbo-20261205'
STEP = SECOND//4
MINUTE = 60*SECOND
NOTIONAL = 1000


def limit_geometry(start, end, maker, taker):
    direction = 1 if end>start else -1
    span = end-start
    limit = end-.38*span
    stop = end-.70*span
    worst_stop = stop*(1-direction*.0003)
    worst_tp = end*(1-direction*.0003)
    loss = direction*(limit-worst_stop)+limit*maker+worst_stop*taker
    reward = direction*(worst_tp-limit)-limit*maker-worst_tp*taker
    if loss<=0 or reward/loss<.29:
        return None
    return direction,limit,stop,end


def trade_through(quote, side, limit):
    _,ask_size,ask,bid,bid_size = quote
    if side==1:
        return ask<limit and ask_size*ask>=NOTIONAL
    return bid>limit and bid_size*bid>=NOTIONAL


def executable(quote, side):
    _,ask_size,ask,bid,bid_size = quote
    return (bid,bid_size) if side==1 else (ask,ask_size)


TRANSFER_DATES = ('2025-08-01','2025-09-01','2025-10-01')
SEPTEMBER_BTC_HASH = '2904386a77f564a37aa2b05cad634b5a497c0ec33bc2ee9e3cedd78c6794aff6'


def render_case(args):
    directory, venue, date, symbol, transfer = args
    path = directory/f'{venue}-{date}-{symbol}.csv.gz'
    begin = int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp())*SECOND
    end = begin+86400*SECOND
    # July 2025 still falls within the reused historical sample.
    with path.open('rb') as stream:
        digest = hashlib.file_digest(stream,'sha256').hexdigest()
    if transfer:
        expected = SEPTEMBER_BTC_HASH if (date,symbol)==('2025-09-01','BTCUSDT') else None
    else:
        gate = ROOT/'docs/research/personal-crypto-cost-calibration-20261205/quotes.json'
        expected = json.loads(gate.read_bytes())['book_samples'][f'{venue}/{date}/{symbol}']['sha256']
    if expected is not None and digest!=expected:
        raise ValueError(f'Quote source has changed: {path.name}')
    quotes = dict(quote_grid(path,venue,symbol,begin,end,range(begin,end,STEP),SECOND))
    fee_maker,fee_taker = .0002,(.0005 if venue=='binance-futures' else .00055)
    counts,ledger = Counter(),[]
    free_at = begin
    for at in range(begin+5*MINUTE,end-11*MINUTE,MINUTE):
        if at<free_at:
            counts['busy'] += 1
            continue
        samples = [quotes[at-i*MINUTE] for i in range(5,-1,-1)]
        if any(q is None for q in samples):
            counts['missing_signal_quote'] += 1
            continue
        mids = [midpoint(q) for q in samples]
        move = mids[-1]/mids[0]-1
        side = 1 if move>0 else -1
        if not .0035<=abs(move)<=.009 or sum(side*(b-a)>0 for a,b in zip(mids[1:],mids[2:]))<3:
            continue
        counts['signal'] += 1
        geometry = limit_geometry(mids[0],mids[-1],fee_maker,fee_taker)
        if geometry is None:
            counts['net_payout_gate'] += 1
            continue
        side,limit,stop,target = geometry
        placed_at = at+STEP
        submitted = quotes[placed_at]
        if submitted is None:
            counts['missing_submission_quote'] += 1
            continue
        if (side==1 and submitted[2]<=limit) or (side==-1 and submitted[3]>=limit):
            counts['post_only_would_cross'] += 1
            continue
        counts['parked'] += 1
        fill = None
        free_at = placed_at+2*MINUTE
        for stamp in range(placed_at+STEP,free_at+STEP,STEP):
            q = quotes[stamp]
            if q and trade_through(q,side,limit):
                fill = stamp
                break
        if fill is None:
            counts['unfilled'] += 1
            continue
        counts['trade_through'] += 1
        expiry = fill+8*MINUTE
        decision_at,reason = expiry,'TIMEOUT'
        for stamp in range(fill,expiry,STEP):
            q = quotes[stamp]
            if q is None:
                continue
            px,_ = executable(q,side)
            if side*(px-stop)<=0:
                decision_at,reason = stamp,'STOP'
                break
            if side*(px-target)>=0:
                decision_at,reason = stamp,'TP1'
                break
        free_at = decision_at+STEP
        q = quotes[free_at]
        exit_at = free_at
        if q is None:
            counts['uncertain_exit'] += 1
            break  # inventory state cannot be assumed flat after an uncertain exit
        ex,depth = executable(q,side)
        if depth*ex<NOTIONAL:
            counts['uncertain_exit'] += 1
            break
        net = side*(ex-limit)/limit-fee_maker-fee_taker*ex/limit
        counts[reason] += 1
        ledger.append({'at_us':at,'fill_us':fill,'exit_us':exit_at,'side':side,'price':limit,'exit':ex,
                       'exit_reason':reason,'net_bps':net*10000})
    return venue,date,symbol,digest,counts,ledger


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('quote_archives',type=Path)
    parser.add_argument('--binance-transfer',action='store_true')
    args=parser.parse_args()
    venues = ('binance-futures',) if args.binance_transfer else VENUES
    dates = TRANSFER_DATES if args.binance_transfer else DATES
    cases = {}
    totals = {venue:Counter() for venue in venues}
    wins = {venue:[] for venue in venues}
    by_date = {venue:Counter() for venue in venues}
    with ProcessPoolExecutor(max_workers=3) as pool:
        jobs = [(args.quote_archives,venue,date,symbol,args.binance_transfer)
                for venue in venues for date in dates for symbol in SYMBOLS]
        for venue,date,symbol,digest,counts,ledger in pool.map(render_case,jobs):
            key=f'{venue}/{date}/{symbol}'
            cases[key]={'sha256':digest,'funnel':counts,'ledger':ledger}
            totals[venue].update(counts)
            wins[venue].extend(d['net_bps'] for d in ledger)
            by_date[venue][date]+=sum(d['net_bps'] for d in ledger)
    file = 'turbo-binance-transfer.json' if args.binance_transfer else 'turbo.json'
    (OUT/file).write_text(json.dumps({
        'cases':cases,
        'venue_summary':{v:{'funnel':totals[v],'resolved':len(wins[v]),
           'win_count':sum(x>0 for x in wins[v]),'mean_net_bps':mean(wins[v]) if wins[v] else None,
           'sum_net_bps_by_date':by_date[v]} for v in venues},
    },indent=2,allow_nan=False)+'\n')


if __name__=='__main__':
    main()
