"""Check funded trough inventory against matched one-minute archive marks."""
from argparse import ArgumentParser
import gzip
from hashlib import sha256
import json
from pathlib import Path

from crypto_prop_2step_campaign import CAPITAL, iso
from crypto_prop_2step_data import HOUR
from crypto_prop_v2_intrabar import market_day


def audit(path, name):
    raw=path.read_bytes()
    arm=json.loads(gzip.decompress(raw))['results'][name]
    sample=arm['continuous']['minimum_funded_observation']
    at=sample['hour']
    available=[]
    marks={}
    trades={}
    for p in sample['positions']:
        symbol=p['symbol']
        day=iso(at)[:10]
        for kind, series in (('markPriceKlines',marks),('klines',trades)):
            series[symbol],data=market_day(symbol,kind,day)
            available.append(data)
    rows=[]
    for t in range(at,at+HOUR,60):
        open_mark=close_mark=adverse=sample['balance']
        touched=[]
        for p in sample['positions']:
            symbol=p['symbol']
            mark=marks[symbol][t]
            side=p['side']
            mult=side*p['quantity']
            open_mark+=mult*(mark[0]-p['entry'])
            close_mark+=mult*(mark[3]-p['entry'])
            adverse+=mult*(mark[2 if side>0 else 1]-p['entry'])
            quote=trades[symbol][t]
            if side*(quote[2 if side>0 else 1]-p['stop'])<=0:
                touched.append([symbol,'stop'])
            if p['target'] is not None and side*(quote[1 if side>0 else 2]-p['target'])>=0:
                touched.append([symbol,'target'])
        rows.append(dict(at=iso(t),open_mark=open_mark,close_mark=close_mark,
                         intra_minute_adverse_bound=adverse,brackets_touched=touched))
    bracket_touch=next((row['at'] for row in rows if row['brackets_touched']),None)
    return dict(variant=name,input_receipt_sha256=sha256(raw).hexdigest(),snapshot=sample,inputs=available,
                min_synchronized_mark=min(min(row['open_mark'],row['close_mark']) for row in rows),
                min_additive_minute_bound=min(row['intra_minute_adverse_bound'] for row in rows),
                bracket_first_touch=bracket_touch,rows=rows,
                internal_floor=.915*CAPITAL,provider_static_floor=.90*CAPITAL,
                scope='A one-hour, fixed-inventory check. The result applies before any bracket execution in that hour. '
                      'The adverse bound adds minute extrema. Minute opens and closes share a timestamp. '
                      'These are Binance marks and trade prints, with no CFT fill or spread evidence.')


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('receipt',type=Path)
    parser.add_argument('variant')
    parser.add_argument('output',type=Path)
    args=parser.parse_args()
    result=audit(args.receipt,args.variant)
    args.output.write_text(json.dumps(result,indent=2)+'\n')
    print({k:result[k] for k in ('variant','min_synchronized_mark','min_additive_minute_bound','bracket_first_touch')})


if __name__=='__main__':
    main()
