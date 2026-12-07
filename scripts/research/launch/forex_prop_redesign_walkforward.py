"""Distinct candidate generation and chronological forecast-to-execution replay."""
from dataclasses import dataclass
from hashlib import sha256
import gzip
import json

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from forex_prop_redesign_signals import OUT, SYMBOLS, Offer, complete, fx_pip, load_quotes, trade_path
from forex_prop_redesign_campaign import DEV, TRANSFER, END, month_starts, run

TIMES = (495,540,585,630)


@dataclass
class Example:
    features: list
    paths: tuple


def generate(books,day):
    samples = []
    for minute in TIMES:
        grid = {s:complete(books.get(s,{}),minute-60,minute) for s in SYMBOLS}
        if not all(grid.values()):
            continue
        for index,symbol in enumerate(SYMBOLS):
            series = grid[symbol]
            bid, ask = series[-1].bid, series[-1].ask
            close = bid[-1]
            high, low = max(b.bid[1] for b in series), min(b.bid[2] for b in series)
            width = high-low
            if width <= 0 or minute not in books[symbol]:
                continue
            pip = fx_pip(symbol)
            stop_distance = min(25*pip,max(7*pip,.8*width))
            relative = [(grid[peer][-1].bid[-1] / grid[peer][0].bid[0] - 1)
                        * (1 if peer == 'USDJPY' else -1) for peer in SYMBOLS if peer != symbol]
            for side in (1,-1):
                row = [side*(close-series[-n].bid[0])/width for n in (1,3,6,12)]
                row += [side*((close-low)/width-.5),side*(close-bid[0])/width,width/close,
                        (ask[-1]-close)/width]
                row += [v*side*(1 if symbol=='USDJPY' else -1) for v in relative]
                row += [int(i==index) for i in range(3)] + [int(m==minute) for m in TIMES]
                offer = Offer('RANKER',symbol,day,minute,side,close-side*stop_distance)
                paths = tuple(trade_path(offer,books[symbol],'FIXED',cost) for cost in (1.,1.5))
                if all(paths):
                    samples.append(Example(row,paths))
    return samples


def fit(rows, model):
    x = [e.features for e in rows]
    y = np.clip([e.paths[1].net_lot/e.paths[1].risk_lot for e in rows],-3,3)
    if model == 'RIDGE_FROZEN':
        learner = make_pipeline(StandardScaler(),Ridge(alpha=50))
    else:
        learner = HistGradientBoostingRegressor(max_iter=60,max_depth=2,min_samples_leaf=40,
                                                learning_rate=.06,random_state=17)
    return learner.fit(x,y)


def choose(day_rows,learner):
    scores = learner.predict([e.features for e in day_rows])
    selected, used = [], set()
    candidates = zip(day_rows,scores)
    for row,score in sorted(candidates,key=lambda x:(x[0].paths[0].offer.minute,-x[1],x[0].paths[0].offer.symbol)):
        symbol = row.paths[0].offer.symbol
        if symbol not in used and score >= .15:
            used.add(symbol)
            selected.append(row)
    return selected


def main():
    days,sources = load_quotes()
    examples = {day:generate(book,day) for day,book in days.items()}
    accounts, ledgers, selections = [],{},[]
    for model in ('RIDGE_FROZEN','BOOST_EXPANDING'):
        scored = {}
        spanning = month_starts(TRANSFER,END)
        for month in spanning:
            cutoff = TRANSFER if model=='RIDGE_FROZEN' else month
            training = [e for day,rows in examples.items() if DEV <= day < cutoff for e in rows]
            learner = fit(training,model)
            cohort = {day:choose(rows,learner) for day,rows in examples.items()
                      if rows and (day.year,day.month)==(month.year,month.month)}
            picked = [e for group in cohort.values() for e in group]
            payoff = [e.paths[1].net_lot/e.paths[1].risk_lot for e in picked]
            selections.append({'model':model,'month':month.isoformat(),'training_before':cutoff.isoformat(),
                               'train_examples':len(training),'selected':len(picked),
                               'stressed_r':sum(payoff),'stressed_ordinal_wins':sum(x>0 for x in payoff)})
            scored.update(cohort)
        for ci,cost in enumerate([1,1.5]):
            paths = {d:[e.paths[ci] for e in group] for d,group in scored.items()}
            for risk in [(.005,.0025,.004),(.008,.005,.0075)]:
                for initial,start,stop,split in [
                    *[('CHALLENGE',m,END,False) for m in spanning],
                    *[('FUNDED',m,m.replace(month=m.month+1),False) for m in spanning],
                    *[(kind,TRANSFER,END,False) for kind in ('FUNDED','INSTANT','MICRO')],
                    ('INSTANT',TRANSFER,END,True),
                ]:
                    key = ':'.join(map(str,(model,cost,initial,start,stop,risk[1],split)))
                    result = run(paths,('RANKER',),'FIXED',start,stop,initial,risk,split=split)
                    ledgers[key] = result.pop('trades')
                    accounts.append({'id':key,'model':model,'cost':cost,'initial':initial,'end':stop.isoformat(),
                                     'risk':risk,'split':split,**result})
    packed = gzip.compress(json.dumps(ledgers,separators=(',',':')).encode(),mtime=0)
    (OUT/'walkforward-trades.json.gz').write_bytes(packed)
    (OUT/'walkforward-receipt.json.gz').write_bytes(gzip.compress((json.dumps({'schema':'forex-prop-walk-forward/v1','sources':
        [{'symbol':s['symbol'],'month':s['month'],'rowsSha256':s['rowsSha256']} for s in sources],
        'trades_sha256':sha256(packed).hexdigest(),'selections':selections,'accounts':accounts},
        indent=2,allow_nan=False)+'\n').encode(),mtime=0))


if __name__=='__main__':
    main()
