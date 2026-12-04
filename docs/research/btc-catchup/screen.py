"""BTC-led follower development screen. Run with Python 3."""
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'vip-prior-day-rs'))
from replay import read, START, END, BAR


def bars(symbol):
    rows = read('klines',symbol,'15m')
    assert [x[0] for x in rows] == list(range(START,END,BAR))
    return [tuple(map(float,x[1:5])) for x in rows]


def event(btc, follower, confirm):
    shock = btc[3]/btc[0]-1
    side = 1 if shock>0 else -1
    if abs(shock)<0.01 or abs(follower[3]/follower[0]-1)>abs(shock)/2:
        return
    if side*(confirm[3]-confirm[0])<=0:
        return
    stop = confirm[2 if side==1 else 1]
    return side,stop,confirm[3]+1.5*(confirm[3]-stop)


def exit_price(bar,side,stop,target):
    o,h,l,_ = bar
    if side*(o-stop)<=0:
        return o
    if side*(o-target)>=0:
        return target
    if (l<=stop if side==1 else h>=stop):
        return stop
    if (h>=target if side==1 else l<=target):
        return target


def proposals(btc,coin):
    for i in range(len(coin)-1):
        setup = event(btc[i],coin[i],coin[i+1])
        if setup:
            yield i+2,setup


def checks():
    flat=(100,100,100,100)
    up=(100,103,99,102)
    down=(100,101,97,98)
    assert list(proposals([up],[flat]))==[]
    assert list(proposals([up,flat],[flat,up]))==[(2,(1,99,106.5))]
    assert list(proposals([down,flat],[flat,down]))==[(2,(-1,101,93.5))]
    assert event(up,up,up) is None and event(up,flat,down) is None
    assert exit_price((100,110,90,100),1,95,105)==95
    assert exit_price((100,110,90,100),-1,105,95)==105
    assert exit_price((92,110,90,100),1,95,105)==92


def main():
    checks()
    btc=bars('BTCUSDT')
    groups=defaultdict(list)
    dates=defaultdict(list)
    for symbol in ['ETHUSDT','SOLUSDT']:
        coin=bars(symbol)
        funding=defaultdict(list)
        for f in read('funding',symbol,'rates'):
            t=int(f['fundingTime'])
            funding[(t-START)//BAR].append((t,float(f['markPrice'])*float(f['fundingRate'])))
        signals=list(proposals(btc,coin))
        for month in ('2025-05','2025-06','2025-07'):
            shocks=[i for i,b in enumerate(btc[:-1]) if abs(b[3]/b[0]-1)>=.01 and datetime.fromtimestamp((START+i*BAR)/1000,timezone.utc).strftime('%Y-%m')==month]
            lag=[i for i in shocks if abs(coin[i][3]/coin[i][0]-1)<=abs(btc[i][3]/btc[i][0]-1)/2]
            print(month,symbol,'BTC shocks',len(shocks),'lagging',len(lag),'confirmed',sum(bool(event(btc[i],coin[i],coin[i+1])) for i in lag))
        for idx,_ in signals:
            dates[datetime.fromtimestamp((START+idx*BAR)/1000,timezone.utc).date().isoformat()].append(symbol)
        for delay in [0,1]:
            free=0
            for idx,(side,stop,target) in signals:
                j=idx+delay
                if j<free or j>=len(coin) or (delay and exit_price(coin[idx],side,stop,target) is not None):
                    continue
                entry=coin[j][0]
                if not min(stop,target)<entry<max(stop,target):
                    continue
                paid=0
                for k in range(j,min(idx+6,len(coin))):
                    price=exit_price(coin[k],side,stop,target)
                    for stamp,value in funding[k]:
                        if (k>j or stamp>START+j*BAR) and (price is None or stamp==START+k*BAR or side*value>0):
                            paid+=side*value
                    if price is None and k==idx+5:
                        price=coin[k][3]
                    if price is None:
                        continue
                    month=datetime.fromtimestamp((START+idx*BAR)/1000,timezone.utc).strftime('%Y-%m')
                    for cost in [8,15]:
                        r=(side*(price-entry)-paid-(entry+price)*cost/10000)/abs(entry-stop)
                        for period in [month,'ALL']:
                            groups[period,delay,cost].append(r)
                    free=k+1
                    break
                else:
                    free=len(coin)
                    print('censored',symbol,idx,delay,file=sys.stderr)
    print('proposal dates (E=ETH,S=SOL; repeated letters are separate events)')
    for d,s in sorted(dates.items()):
        print(d,''.join(x[0] for x in s))
    print('period delay_min cost closed closes/day win_pct avg_win_R avg_loss_R net_R mean_R PF')
    if not groups:
        print('All months, both delays and costs: zero closes, zero closes/day, zero total net R; win rate, payoff, expectancy and PF undefined.')
    for (p,d,c),v in sorted(groups.items()):
        gains=[x for x in v if x>0]; losses=[x for x in v if x<0]
        days={'ALL':92,'2025-05':31,'2025-06':30,'2025-07':31}[p]
        print(p,d*15,c,len(v),*[round(x,3) for x in (len(v)/days,100*len(gains)/len(v),mean(gains) if gains else 0,mean(losses) if losses else 0,sum(v),mean(v),-sum(gains)/sum(losses) if losses else float('inf'))])


if __name__=='__main__':
    main()
