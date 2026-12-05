"""Frozen Aggressive intraday challenger and incremental account comparison."""
from bisect import bisect_right
from collections import Counter
import hashlib
import json
from pathlib import Path

from personal_crypto_cost_replay import replay
from personal_crypto_intraday_playbook import atr
from commercial_d import load
from commercial_e import load_broader
from personal_crypto_lineup import source_offers
from personal_crypto_one_percent import HOUR
from prepare_crypto_validation import aggregate
from crypto_development import ROOT

OUT = ROOT / 'docs/research/personal-crypto-aggressive-turbo-20261205'
STRATEGY = 'H1_H4_TREND_RECLAIM'


def ema(rows, periods):
    values = []
    for row in rows:
        values.append(row['c'] if not values else values[-1]+2*(row['c']-values[-1])/(periods+1))
    return values


def candidates(symbol, frames, start, end):
    quarter = frames['15m'] if '15m' in frames else aggregate(frames['5m'],'5m','15m')
    hours = aggregate(quarter,'15m','1h')
    higher = frames['4h']
    higher_at = [b['t']+4*HOUR for b in higher]
    fast, slow = ema(higher,20), ema(higher,50)
    hourly = ema(hours,20)
    for i in range(21,len(hours)):
        current = hours[i]
        at = current['t']+HOUR
        if not start<=at<end:
            continue
        h = bisect_right(higher_at,at)-1
        if h<50 or at-higher_at[h]>=4*HOUR:
            continue
        last = hours[i-1]
        basis = hourly[i-1]
        volatility = atr(hours[i-15:i])
        for side in (1,-1):
            if min(side*(fast[h]-slow[h]), side*(slow[h]-slow[h-1]))<=0:
                continue
            wick = current['l'] if side==1 else current['h']
            prior_wick = last['l'] if side==1 else last['h']
            if side*(last['c']-basis)>=0 or side*(wick-basis)>0:
                continue
            if min(side*(current['c']-basis),side*(current['c']-current['o']))<=0:
                continue
            stop = side*min(side*wick,side*prior_wick)-side*.25*volatility
            distance = side*(current['c']-stop)
            if not .0035<=distance/current['c']<=.02:
                continue
            target = current['c']+side*2.5*distance
            yield dict(at=at,symbol=symbol,strategy_id=STRATEGY,side=side,reference=current['c'],
                       stop=stop,tp1=target,target=target,maximum_hold_ms=12*HOUR,partial_fraction=0)


def main():
    quote = ROOT/'docs/research/personal-crypto-cost-calibration-20261205/quotes.json'
    reserves = {k:v['reserve_bps_per_side'] for k,v in json.loads(quote.read_bytes())['venue_summary'].items()}
    results = {}
    for scope in ('HISTORY','NOVEMBER'):
        data,saved,digest = (load if scope=='HISTORY' else load_broader)(scope)
        retained = source_offers(data,saved)['selected']['swings']
        added = [s for symbol in data['prices'] for s in candidates(symbol,data['frames'][symbol],data['start'],data['end'])]
        case = replay(data,{'swings':retained,'intraday':added,'combined':retained+added},reserves,
                      lineup_names=('swings','intraday','combined'), rank_by_net_reward=True)
        results[scope] = {'input_sha256':digest,'raw_intraday':len(added),
                          'raw_directions':Counter(s['side'] for s in added),'cases':case}
    (OUT/'aggressive.json').write_text(json.dumps({
        'source_sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'quote_sha256':hashlib.sha256(quote.read_bytes()).hexdigest(),
        'scopes':results,
    },indent=2,allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
